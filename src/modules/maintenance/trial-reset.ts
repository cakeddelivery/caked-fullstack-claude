import { sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { appSettings, auditLogs } from '../../db/schema.js';
import { BOOKS_START_KEY } from '../finance/books-start.js';
import { FEES_START_KEY } from '../finance/fee-start.js';
import { BOOKS_LOCK_KEY } from '../reports/period-lock.js';

/**
 * Reset data uji coba untuk rilis resmi (Cak Ed, 15 Des 2026). Skrip: scripts/reset-trial-data.ts.
 * Setiap tabel di database HARUS tercatat di CLEAR_TABLES atau KEEP_TABLES; tabel baru yang belum dikelompokkan membuat reset
 * (dan tes `trial-reset.test.ts`) berhenti, supaya tabel baru tidak terlewat diam-diam seperti terjadi sejak reset 1 Nov 2026.
 */

/** Dihapus seluruh barisnya, anak sebelum induk supaya foreign key tidak menghalangi. */
export const CLEAR_TABLES = [
  'game_purchases', 'game_prizes', 'game_runs', 'game_players',
  'vouchers', 'voucher_batches', 'reward_redemptions', 'rewards', 'ratings',
  'support_status_events', 'support_messages', 'support_requests',
  'staff_shift_complaints', 'staff_shift_reports', 'staff_attendance', 'staff_duty_sessions', 'driver_attendance',
  'order_messages', 'order_portal_links', 'order_item_checks', 'order_items',
  'invoice_items', 'invoices', 'payments',
  'driver_progress_snapshots', 'order_assignments', 'order_offers', 'order_events',
  'partner_claim_signatures', 'partner_claim_documents', 'partner_order_stops', 'partner_orders',
  'driver_topup_codes', 'driver_deposits', 'driver_balance_entries', 'driver_leaves', 'driver_monthly_rewards',
  'driver_kasbons', 'staff_kasbon_repayments', 'staff_kasbons',
  'orders',
  'daily_close_runs', 'driver_weekly_close_runs', 'transfer_claims', 'driver_refund_requests',
  'payroll_slips', 'salary_withdrawals', 'staff_bpjstk_payments', 'operating_expenses', 'other_incomes',
  'account_reconciliations', 'account_transactions', 'merchant_settlements',
  'merchant_banner_submissions', 'merchant_banner_placements',
  'driver_status_events', 'driver_locations',
  'notification_outbox', 'idempotency_records', 'ai_parser_logs', 'otp_challenges', 'email_otp_challenges', 'wa_login_challenges',
] as const;

/**
 * Dipertahankan: akun (staf, driver, merchant, PELANGGAN beserta alamat dan loginnya), master data (region, tarif, layanan, kategori,
 * pengaturan, hak akses), outlet dan produk, dokumen driver, jejak audit. Beberapa diubah sebagian oleh reset: drivers, merchants,
 * company_accounts, app_settings, file_assets (hanya file bukti transaksi).
 */
export const KEEP_TABLES = [
  'account_google_identities', 'additional_charges', 'ai_action_approvals', 'ai_action_proposals', 'ai_action_requests', 'ai_agents', 'app_settings', 'areas', 'audit_logs',
  'cancel_reasons', 'commission_rules', 'company_accounts', 'customer_addresses', 'customers', 'devices', 'driver_announcement_reads', 'driver_announcements',
  'driver_applications', 'driver_change_requests', 'driver_documents', 'driver_fee_rules', 'driver_kasbon_access', 'driver_reward_levels', 'driver_vehicles', 'drivers', 'file_assets',
  'geofence_configs', 'item_size_tiers', 'merchant_applications', 'merchant_branch_hours', 'merchant_branches', 'merchant_categories', 'merchant_fee_rules',
  'merchant_product_option_choices', 'merchant_product_option_groups', 'merchant_product_photos', 'merchant_product_skus', 'merchant_product_variant_groups',
  'merchant_product_variant_options', 'merchant_products', 'merchant_promos', 'merchant_staff', 'merchants', 'message_templates', 'operating_hours', 'outlet_changes',
  'outlet_submissions', 'outlets', 'partner_drivers', 'partner_services', 'partners', 'permissions', 'places_usage', 'products', 'push_subscriptions', 'rating_configs',
  'rbac_idempotency', 'region_boundaries', 'reward_rules', 'role_permissions', 'roles', 'service_api_keys', 'service_quantity_tiers', 'service_types', 'service_units',
  'sessions', 'setup_charges', 'staff_applications', 'staff_invite_links', 'staff_profiles', 'step_up_challenges', 'user_passwords', 'user_roles', 'user_step_up_pins', 'users',
] as const;

/**
 * Order arsip hasil impor Order Historis (Admin > Impor Data atau scripts/import-order-archive.ts) dipertahankan beserta event impornya
 * (Cak Ed, 20 Des 2026: order asli Januari-Oktober 2026 diimpor sebelum reset supaya ada waktu memeriksa). Order arsip tidak punya saldo,
 * kas, invoice, atau file, jadi tidak ada tabel transaksi lain yang ikut tertahan.
 */
export const ARCHIVE_ORDER = sql`source = 'ADMIN_INPUT' and coalesce(pricing_snapshot->>'imported', '') = 'true'`;
const KEEP_ARCHIVE_CLAUSE: Partial<Record<(typeof CLEAR_TABLES)[number], ReturnType<typeof sql>>> = {
  orders: sql`not (${ARCHIVE_ORDER})`,
  order_events: sql`not exists (select 1 from orders kept where kept.id = order_events.order_id and kept.source = 'ADMIN_INPUT' and coalesce(kept.pricing_snapshot->>'imported', '') = 'true')`,
};

/** Pemilik file bukti dan foto transaksi yang ikut terhapus (barisnya; file di R2 dibiarkan). */
export const FILE_OWNER_TYPES = ['ORDER', 'DRIVER_DEPOSIT', 'DRIVER_REFUND_REQUEST', 'PAYROLL_SLIP', 'STAFF_SHIFT_COMPLAINT', 'TRANSFER_CLAIM', 'DRIVER_ATTENDANCE', 'DRIVER_KASBON', 'STAFF_KASBON'] as const;

export type ResetOptions = {
  /** Tanggal pertama pembukuan resmi (YYYY-MM-DD): iuran/denda, gaji, pajak, hadiah, dan game baru dihitung mulai tanggal ini; juga tanggal saldo awal. */
  startDate: string;
  /** Saldo awal rekening Saldo. Rilis resmi: 0 dulu, lalu diketik Owner dari rekening koran. */
  openingBalance: number;
  execute: boolean;
  actorNote?: string;
};
export type ResetReport = { rows: [string, number][]; removedKeys: string[] };

class DryRunDone extends Error {}

/** Tabel di database yang belum dikelompokkan (kosong bila semuanya tercatat). */
export async function unclassifiedTables(db: Database | Transaction): Promise<string[]> {
  const rows = (await db.execute(sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`)) as unknown as { table_name: string }[];
  const known = new Set<string>([...CLEAR_TABLES, ...KEEP_TABLES]);
  // Tabel pencatat migrasi milik drizzle ikut diabaikan.
  return rows.map((row) => row.table_name).filter((name) => !known.has(name) && !name.startsWith('__drizzle')).sort();
}

async function count(tx: Transaction, table: string): Promise<number> {
  const result = await tx.execute(sql.raw(`select count(*)::int as total from "${table}"`));
  return Number((result as unknown as { total: number }[])[0]?.total ?? 0);
}

async function scalar(tx: Transaction, query: ReturnType<typeof sql>): Promise<number> {
  const result = await tx.execute(query);
  return Number((result as unknown as { total: number }[])[0]?.total ?? 0);
}

export async function runTrialReset(db: Database, options: ResetOptions): Promise<ResetReport> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(options.startDate)) throw new Error('startDate must be YYYY-MM-DD.');
  if (!Number.isInteger(options.openingBalance) || options.openingBalance < 0) throw new Error('openingBalance must be a whole rupiah amount of 0 or more.');
  const report: ResetReport = { rows: [], removedKeys: [] };
  try {
    await db.transaction(async (tx) => {
      // Koneksi aplikasi dibatasi 10 detik per perintah. Menghapus file_assets memeriksa kunci asing ke banyak tabel besar untuk tiap baris,
      // jadi pada data asli (gladi 20 Des 2026: 3.155 file) perintah itu melewati batas dan seluruh reset dibatalkan. Skrip ini dijalankan sekali oleh Owner.
      await tx.execute(sql`set local statement_timeout = 0`);
      const missing = await unclassifiedTables(tx);
      if (missing.length) throw new Error('Tabel belum dikelompokkan di trial-reset.ts (CLEAR_TABLES atau KEEP_TABLES): ' + missing.join(', ') + '. Tidak ada yang diubah.');

      for (const table of CLEAR_TABLES) {
        const keepClause = KEEP_ARCHIVE_CLAUSE[table];
        if (keepClause) {
          const removed = await tx.execute(sql`delete from ${sql.identifier(table)} where ${keepClause} returning 1`);
          report.rows.push([table, (removed as unknown as unknown[]).length]);
          continue;
        }
        const before = await count(tx, table);
        await tx.execute(sql.raw(`delete from "${table}"`));
        report.rows.push([table, before]);
      }
      const archive = (await tx.execute(sql`select count(*)::int as total, to_char(min(created_at) at time zone 'Asia/Jakarta', 'YYYY-MM-DD') as first, to_char(max(created_at) at time zone 'Asia/Jakarta', 'YYYY-MM-DD') as last from orders`)) as unknown as { total: number; first: string | null; last: string | null }[];
      const kept = archive[0]!;
      report.rows.push(['order arsip impor (dipertahankan' + (kept.total ? ', ' + kept.first + ' s/d ' + kept.last : '') + ')', Number(kept.total)]);
      report.rows.push(['pelanggan (dipertahankan)', await count(tx, 'customers')]);

      const files = await tx.execute(sql`delete from file_assets where owner_type in (${sql.join(FILE_OWNER_TYPES.map((type) => sql`${type}`), sql`, `)}) returning id, object_key`);
      report.removedKeys.push(...(files as unknown as { object_key: string }[]).map((row) => row.object_key));
      report.rows.push(['file_assets (bukti & foto transaksi)', report.removedKeys.length]);

      // Driver dan merchant: saldo, rating, dan penghitung berjalan kembali ke awal. Akun, level, Gacor, dan dokumen tetap.
      await tx.execute(sql`update drivers set balance_amount = 0, current_active_order_count = 0, rating_summary = null, quality_score = null, quality_updated_at = null,
        bid_status = 'OFF_BID', current_operational_state = null, stay_since = null, offer_miss_count = 0, offer_miss_date = null`);
      await tx.execute(sql`update merchants set balance_amount = 0, rating_summary = null`);

      await tx.execute(sql`update company_accounts set opening_balance = 0, opening_date = ${options.startDate} where type <> 'SALDO'`);
      const saldo = (await tx.execute(sql`update company_accounts set opening_balance = ${options.openingBalance}, opening_date = ${options.startDate} where type = 'SALDO' and status = 'ACTIVE' and deleted_at is null returning name`)) as unknown as { name: string }[];
      if (saldo.length !== 1) throw new Error('Expected exactly one active Saldo account, found ' + saldo.length + '. Nothing was changed.');
      report.rows.push(['saldo awal rekening ' + saldo[0]!.name + ' (bertanggal ' + options.startDate + ')', options.openingBalance]);

      // Tanggal mulai: penjadwal menyusul hari tanpa catatan tutup, jadi tanpa tanggal ini hari sebelum rilis ikut ditagih. Hadiah bulanan, game,
      // gaji, dan pajak juga mulai dari bulan tanggal ini. Tutup Buku dilepas (Owner menutup sampai 31 Des sesudah 1 Jan).
      for (const key of [FEES_START_KEY, BOOKS_START_KEY]) {
        await tx.insert(appSettings).values({ key, value: options.startDate }).onConflictDoUpdate({ target: appSettings.key, set: { value: options.startDate, updatedAt: new Date() } });
      }
      await tx.execute(sql`delete from app_settings where key = ${BOOKS_LOCK_KEY}`);
      report.rows.push(['tanggal mulai iuran/denda dan pembukuan ' + options.startDate, 1]);

      // Pemeriksaan akhir di dalam transaksi: ada yang meleset berarti dibatalkan, tidak ada yang berubah.
      const leftovers: string[] = [];
      for (const table of CLEAR_TABLES) {
        const keepClause = KEEP_ARCHIVE_CLAUSE[table];
        const left = keepClause ? await scalar(tx, sql`select count(*)::int as total from ${sql.identifier(table)} where ${keepClause}`) : await count(tx, table);
        if (left) leftovers.push(table);
      }
      if (leftovers.length) throw new Error('Tabel belum kosong setelah dihapus: ' + leftovers.join(', '));
      if (await scalar(tx, sql`select (select count(*) from drivers where balance_amount <> 0) + (select count(*) from merchants where balance_amount <> 0) as total`)) throw new Error('Masih ada saldo driver atau merchant bukan 0.');
      report.rows.push(['pemeriksaan akhir: semua tabel transaksi kosong (kecuali order arsip impor), saldo driver dan merchant 0', 1]);

      if (!options.execute) throw new DryRunDone();
      await tx.insert(auditLogs).values({ actorType: 'SYSTEM', source: 'system', action: 'trial.data.reset', entityType: 'system', entityId: '00000000-0000-0000-0000-000000000000', correlationId: 'reset-trial-data', afterData: { start_date: options.startDate, opening_balance: options.openingBalance, cleared: Object.fromEntries(report.rows) } });
    });
  } catch (error) {
    if (!(error instanceof DryRunDone)) throw error;
  }
  return report;
}

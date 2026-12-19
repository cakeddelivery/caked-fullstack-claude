/**
 * Membersihkan data uji coba untuk rilis resmi (Owner, 1 Jan 2027). Versi pertama dipakai 1 Nov 2026; diperbarui 15 Des 2026.
 *
 * Dihapus: semua order beserta invoice, pembayaran, chat, penawaran dispatch, progres, rating; order Mitra RS; seluruh buku saldo driver
 * (top-up, komisi, iuran, hadiah); izin driver; hadiah bulanan; game balap; pengeluaran, pemasukan lain, slip gaji, penarikan gaji; rekap tutup
 * harian dan mingguan; absensi driver dan staf; Klaim TF; refund; penyelesaian merchant; iklan banner; mutasi dan cek rekening; antrean WhatsApp.
 * Diatur ulang: saldo driver dan merchant 0, rating, status ON/OFF BID, saldo awal rekening (sesuai --opening-balance, bertanggal --start-date).
 * Dipertahankan: akun staf, driver, merchant, PELANGGAN (beserta alamat dan loginnya), master data, tarif, pengaturan, outlet, produk, dokumen, jejak audit.
 *
 * Default simulasi (semuanya di dalam satu transaksi, mencetak jumlah baris, lalu dibatalkan). Eksekusi butuh --execute dan --confirm "HAPUS DATA UJICOBA".
 *
 * Di server (setelah cadangan baru; pakai exec, bukan run):
 *   docker compose --env-file .env.production -f docker-compose.prod.yml exec app node dist/scripts/reset-trial-data.js --start-date 2027-01-01
 *   docker compose --env-file .env.production -f docker-compose.prod.yml exec app node dist/scripts/reset-trial-data.js --start-date 2027-01-01 --execute --confirm "HAPUS DATA UJICOBA"
 * Saldo awal rekening biasanya 0 di sini dan diketik Owner dari rekening koran (--opening-balance hanya bila sudah pasti).
 */
import { unlink } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { loadConfig } from '../src/config/env.js';
import { createDatabase } from '../src/db/client.js';
import { runTrialReset } from '../src/modules/maintenance/trial-reset.js';

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  return value && !value.startsWith('--') ? value : undefined;
}

const CONFIRM_PHRASE = 'HAPUS DATA UJICOBA';
const startDate = argument('start-date');
if (!startDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw new Error('Missing --start-date YYYY-MM-DD (tanggal pertama pembukuan resmi, mis. --start-date 2027-01-01).');
const openingBalance = argument('opening-balance') === undefined ? 0 : Number(argument('opening-balance'));
if (!Number.isInteger(openingBalance) || openingBalance < 0) throw new Error('--opening-balance must be whole rupiah (default 0).');
const execute = process.argv.includes('--execute');
if (execute && argument('confirm') !== CONFIRM_PHRASE) throw new Error(`Executing needs --confirm "${CONFIRM_PHRASE}".`);

const config = loadConfig();
const { db, client } = createDatabase(config.databaseUrl);
try {
  const report = await runTrialReset(db, { startDate, openingBalance, execute });
  // Hanya setelah commit: file bukti di disk lokal. Penyimpanan R2 dibiarkan.
  if (execute && config.storageDir && !config.objectStorage) {
    const root = resolve(config.storageDir);
    let removed = 0;
    for (const key of report.removedKeys) {
      const target = resolve(join(root, key));
      if (!target.startsWith(root + sep)) continue;
      try { await unlink(target); removed += 1; } catch { /* already gone */ }
    }
    report.rows.push(['file di disk dihapus', removed]);
  } else if (execute && report.removedKeys.length) report.rows.push(['file di disk (R2 atau tanpa STORAGE_DIR) tidak dihapus', report.removedKeys.length]);
  console.info((execute ? 'DIHAPUS' : 'SIMULASI (tidak ada yang diubah)') + ' - jumlah baris per tabel:');
  for (const [label, total] of report.rows) console.info('  ' + label.padEnd(66) + String(total));
  if (!execute) console.info('\nJalankan lagi dengan --execute --confirm "' + CONFIRM_PHRASE + '" untuk benar-benar menghapus.');
} finally {
  await client.end();
}
